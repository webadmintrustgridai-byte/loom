import { useEffect } from "react";
import { Outlet, createFileRoute, useRouterState, useNavigate } from "@tanstack/react-router";
import { Notice } from "../components/feedback";
import { StudentPortalAuth } from "../components/student-portal-auth";
import { StudentShell } from "../components/student-shell";
import { StudentStoreProvider, useStudentStore } from "../lib/student-store";

export const Route = createFileRoute("/student")({
  component: StudentRootLayout,
});

function StudentRootLayout() {
  return (
    <StudentStoreProvider>
      <StudentGuard />
    </StudentStoreProvider>
  );
}

function StudentGuard() {
  const { user, authReady, authError, retryAuth } = useStudentStore();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();

  const isLegacyAuthPage = pathname === "/student/login" || pathname === "/student/signup";

  useEffect(() => {
    if (!authReady) return;
    if (user && isLegacyAuthPage) {
      void navigate({ to: "/student/dashboard" });
    }
  }, [authReady, user, isLegacyAuthPage, navigate]);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div role="status" className="flex flex-col items-center gap-3 text-center">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
          <p className="text-sm font-medium text-slate-600">Loading Student Portal…</p>
        </div>
      </div>
    );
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

  if (!user) {
    const mode = pathname === "/student/signup" ? "register" : "login";
    return <StudentPortalAuth key={mode} initialMode={mode} />;
  }

  return (
    <StudentShell>
      <Outlet />
    </StudentShell>
  );
}
