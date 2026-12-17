import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useNotifications } from "./use-notifications";
import { useSession } from "./use-session";

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  phone: string;
  portalRole: "reviewer" | "super_admin";
  organization: string;
  designation: string;
};

function useAdminStoreValue() {
  const { user, ready, loadError, reload, signIn, signOut } =
    useSession<AdminUser>("/api/admin/auth");
  const { notifications, unreadCount, markRead, markAllRead } = useNotifications(
    "/api/admin",
    user?.id,
  );
  const login = useCallback(
    (email: string, password: string, mfaCode?: string) =>
      signIn("login", { email, password, ...(mfaCode ? { mfaCode } : {}) }),
    [signIn],
  );
  const demoLogin = useCallback(
    (role: "super_admin" | "reviewer") => signIn("demo", { role }),
    [signIn],
  );

  return useMemo(
    () => ({
      user,
      authReady: ready,
      authError: loadError,
      retryAuth: reload,
      isSuperAdmin: user?.portalRole === "super_admin",
      notifications,
      unreadCount,
      login,
      demoLogin,
      logout: signOut,
      markNotificationRead: markRead,
      markAllNotificationsRead: markAllRead,
    }),
    [
      user,
      ready,
      loadError,
      reload,
      notifications,
      unreadCount,
      login,
      demoLogin,
      signOut,
      markRead,
      markAllRead,
    ],
  );
}

const AdminStoreContext = createContext<ReturnType<typeof useAdminStoreValue> | null>(null);

export function AdminStoreProvider({ children }: { children: ReactNode }) {
  return <AdminStoreContext value={useAdminStoreValue()}>{children}</AdminStoreContext>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAdminStore() {
  const ctx = useContext(AdminStoreContext);
  if (!ctx) throw new Error("useAdminStore must be used inside AdminStoreProvider.");
  return ctx;
}
