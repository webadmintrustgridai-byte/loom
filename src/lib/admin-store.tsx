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

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  phone: string;
  portalRole: "reviewer" | "super_admin";
  organization: string;
  designation: string;
};

export type AdminNotification = {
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

type AdminStoreContextValue = {
  user: AdminUser | null;
  authReady: boolean;
  isSuperAdmin: boolean;
  notifications: AdminNotification[];
  unreadCount: number;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  demoLogin: (role: "super_admin" | "reviewer") => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
};

const AdminStoreContext = createContext<AdminStoreContextValue | null>(null);

export function AdminStoreProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/notifications", { credentials: "include" });
      if (!res.ok) return;
      const data = (await res.json()) as { notifications?: AdminNotification[] };
      if (Array.isArray(data.notifications)) {
        setNotifications(data.notifications);
      }
    } catch {
      // ignore transient network error
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/auth/me", { credentials: "include" });
        if (!active) return;
        if (res.ok) {
          const data = (await res.json()) as {
            authenticated?: boolean;
            user?: AdminUser | null;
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
      setNotifications([]);
      return;
    }

    void refreshNotifications();

    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/notifications/stream", { withCredentials: true });
    const handler = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as AdminNotification;
        setNotifications((prev) => {
          if (prev.some((n) => n.id === payload.id)) return prev;
          return [payload, ...prev];
        });
        toast.info(payload.title, {
          description: payload.message,
        });
      } catch {
        // ignore invalid event payload
      }
    };
    source.addEventListener("notification", handler as EventListener);
    return () => {
      source.removeEventListener("notification", handler as EventListener);
      source.close();
    };
  }, [user, refreshNotifications]);

  const login = useCallback(async (email: string, password: string) => {
    try {
      const res = await apiFetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: AdminUser;
        error?: string;
      };
      if (!res.ok || !data.success || !data.user) {
        return { ok: false, error: data.error || "Invalid administrator credentials." };
      }
      setUser(data.user);
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error while signing in." };
    }
  }, []);

  const demoLogin = useCallback(async (role: "super_admin" | "reviewer") => {
    try {
      const res = await apiFetch("/api/admin/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: AdminUser;
        error?: string;
      };
      if (!res.ok || !data.success || !data.user) {
        return { ok: false, error: data.error || "Quick sign-in unavailable." };
      }
      setUser(data.user);
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error during quick sign-in." };
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch("/api/admin/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
      setNotifications([]);
    }
  }, []);

  const markNotificationRead = useCallback(async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    await apiFetch(`/api/admin/notifications/${encodeURIComponent(id)}/read`, {
      method: "POST",
    }).catch(() => {});
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    await apiFetch("/api/admin/notifications/read-all", { method: "POST" }).catch(() => {});
  }, []);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const value = useMemo<AdminStoreContextValue>(
    () => ({
      user,
      authReady,
      isSuperAdmin: user?.portalRole === "super_admin",
      notifications,
      unreadCount,
      login,
      demoLogin,
      logout,
      refreshNotifications,
      markNotificationRead,
      markAllNotificationsRead,
    }),
    [
      user,
      authReady,
      notifications,
      unreadCount,
      login,
      demoLogin,
      logout,
      refreshNotifications,
      markNotificationRead,
      markAllNotificationsRead,
    ],
  );

  return <AdminStoreContext.Provider value={value}>{children}</AdminStoreContext.Provider>;
}

export function useAdminStore() {
  const ctx = useContext(AdminStoreContext);
  if (!ctx) {
    throw new Error("useAdminStore must be used inside AdminStoreProvider.");
  }
  return ctx;
}
