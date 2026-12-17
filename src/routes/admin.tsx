import { useEffect } from "react";
import { Outlet, createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
import { AdminShell } from "../components/admin-shell";
import { AdminSignIn } from "../components/admin-sign-in";
import { Notice } from "../components/feedback";
import { AdminStoreProvider, useAdminStore } from "../lib/admin-store";

export const Route = createFileRoute("/admin")({
  component: AdminRootLayout,
});

function AdminRootLayout() {
  return (
    <AdminStoreProvider>
      <AdminGuard />
    </AdminStoreProvider>
  );
}

function AdminGuard() {
  const { user, authReady, authError, retryAuth } = useAdminStore();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();

  const isAuthPage = pathname === "/admin/login";

  useEffect(() => {
    if (!authReady) return;
    if (user && isAuthPage) {
      void navigate({ to: "/admin/dashboard" });
    }
  }, [authReady, user, isAuthPage, navigate]);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-white">
        <div role="status" className="flex flex-col items-center gap-3 text-center">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-indigo-400 border-t-transparent" />
          <p className="text-sm font-medium text-slate-300">Checking your sign-in…</p>
        </div>
      </div>
    );
  }

  if (isAuthPage) {
    return <Outlet />;
  }

  if (!user && authError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <Notice onRetry={() => void retryAuth()} className="max-w-md">
          {authError}
        </Notice>
      </main>
    );
  }

  // Signing in here keeps the address, so a link to one submission still opens it.
  if (!user) return <AdminSignIn />;

  return (
    <AdminShell>
      <Outlet />
    </AdminShell>
  );
}
