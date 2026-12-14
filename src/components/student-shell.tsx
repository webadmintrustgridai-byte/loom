import { useState, type ReactNode } from "react";
import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import {
  Bell,
  FileVideo2,
  LayoutDashboard,
  LogOut,
  Menu,
  Upload,
  UserCircle2,
  Video,
  X,
  RefreshCw,
} from "lucide-react";
import { Logo } from "./logo";
import { useStudentStore } from "../lib/student-store";

export function StudentShell({ children }: { children: ReactNode }) {
  const { user, logout, unreadCount, reuploadRequests, notifications, markNotificationRead } =
    useStudentStore();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);

  const navItems = [
    {
      to: "/student/dashboard" as const,
      label: "Dashboard",
      icon: LayoutDashboard,
      badge: 0,
    },
    {
      to: "/student/record" as const,
      label: "Record Video",
      icon: Video,
      badge: 0,
    },
    {
      to: "/student/upload" as const,
      label: "Upload Video",
      icon: Upload,
      badge: 0,
    },
    {
      to: "/student/submissions" as const,
      label: "Submissions & Feedback",
      icon: FileVideo2,
      badge: reuploadRequests.length,
    },
    {
      to: "/student/notifications" as const,
      label: "Notifications",
      icon: Bell,
      badge: unreadCount,
    },
    {
      to: "/student/profile" as const,
      label: "My Profile",
      icon: UserCircle2,
      badge: 0,
    },
  ];

  const handleLogout = async () => {
    await logout();
    await navigate({ to: "/student/login" });
  };

  const recentNotifications = notifications.slice(0, 5);

  return (
    <div className="min-h-screen bg-slate-50/70 text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 lg:hidden"
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <Link to="/student/dashboard" className="flex items-center gap-2.5">
              <Logo />
              <div className="leading-tight">
                <span className="block text-sm font-bold tracking-tight text-slate-900">
                  TRUSTGRID
                </span>
                <span className="block text-[11px] font-medium text-indigo-600">
                  Student Video Portal
                </span>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-2.5">
            {reuploadRequests.length > 0 && (
              <Link
                to="/student/submissions"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {reuploadRequests.length} Re-upload Requested
              </Link>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl z-50">
                  <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Recent Alerts
                    </span>
                    <Link
                      to="/student/notifications"
                      onClick={() => setBellOpen(false)}
                      className="text-xs font-semibold text-indigo-600 hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  {recentNotifications.length === 0 ? (
                    <p className="py-4 text-center text-xs text-slate-500">No notifications yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-72 overflow-y-auto">
                      {recentNotifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            await markNotificationRead(n.id);
                            setBellOpen(false);
                            if (n.submissionId) {
                              await navigate({
                                to: "/student/submissions/$submissionId",
                                params: { submissionId: n.submissionId },
                              });
                            }
                          }}
                          className={`w-full rounded-xl p-2.5 text-left transition-colors ${
                            n.read
                              ? "bg-white hover:bg-slate-50"
                              : "bg-indigo-50/70 hover:bg-indigo-50"
                          }`}
                        >
                          <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">
                            {n.message}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="hidden sm:flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
              <div className="grid h-7 w-7 place-items-center rounded-full bg-indigo-600 text-xs font-bold text-white">
                {user?.name?.charAt(0)?.toUpperCase() || "S"}
              </div>
              <div className="leading-tight">
                <p className="text-xs font-semibold text-slate-900">{user?.name || "Student"}</p>
                <p className="text-[11px] text-slate-500">
                  {user?.year && user?.semester
                    ? `${user.year} · ${user.semester}`
                    : user?.applicationNumber || user?.email || ""}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Switch Student</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-6 px-4 py-6 sm:px-6 pb-24 lg:pb-8">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 lg:block">
          <div className="sticky top-24 space-y-4">
            <nav className="rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-sm space-y-1">
              {navItems.map((item) => {
                const active =
                  pathname === item.to ||
                  (item.to !== "/student/dashboard" && pathname.startsWith(item.to));
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all ${
                      active
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </span>
                    {item.badge > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          active ? "bg-white/20 text-white" : "bg-indigo-100 text-indigo-700"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>

            <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-white p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">
                Active Student Session
              </p>
              <p className="mt-1.5 text-sm font-semibold text-slate-900">
                {user?.year && user?.semester
                  ? `${user.year} · ${user.semester}`
                  : user?.applicationNumber || "Student Session"}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 truncate">{user?.email}</p>
              <Link
                to="/student/record"
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors"
              >
                <Video className="h-3.5 w-3.5" />
                Start New Recording
              </Link>
            </div>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
              onClick={() => setMobileOpen(false)}
            />
            <div className="relative z-10 flex w-72 flex-col bg-white p-4 shadow-2xl">
              <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
                <Logo />
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="space-y-1 flex-1">
                {navItems.map((item) => {
                  const active = pathname.startsWith(item.to);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileOpen(false)}
                      className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium ${
                        active ? "bg-indigo-600 text-white" : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4" />
                        {item.label}
                      </span>
                      {item.badge > 0 && (
                        <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-bold text-white">
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </nav>
            </div>
          </div>
        )}

        {/* Main Content */}
        <main className="min-w-0 flex-1">{children}</main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur lg:hidden">
        <div className="grid grid-cols-5">
          {navItems.slice(0, 5).map((item) => {
            const active = pathname.startsWith(item.to);
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`relative flex flex-col items-center justify-center py-2 text-[10px] font-medium ${
                  active ? "text-indigo-600" : "text-slate-500"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="mt-0.5 truncate max-w-[64px]">{item.label.split(" ")[0]}</span>
                {item.badge > 0 && (
                  <span className="absolute top-1 right-3 h-2 w-2 rounded-full bg-rose-600" />
                )}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
